// Package viewer embeds the static files the browser viewer is made of.
package viewer

import "embed"

// Files holds the viewer's static assets. The directory is also publishable as-is.
//
//go:embed index.html
var Files embed.FS
