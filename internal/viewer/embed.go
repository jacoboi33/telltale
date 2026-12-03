// Package viewer embeds the static files the browser viewer is made of.
package viewer

import "embed"

// Files holds every file the page loads: index.html, styles.css, favicon.svg,
// the ES modules in js/ and the bundled samples. js/package.json, which only
// marks the modules for Node's test runner, and test/ are left out.
//
//go:embed index.html styles.css favicon.svg js/*.js sample/*
var Files embed.FS
