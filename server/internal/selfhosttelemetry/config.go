package selfhosttelemetry

import (
	"log/slog"
	"net/url"
	"strings"
)

// Config is read once during API server startup.
type Config struct {
	Enabled  bool
	Endpoint string
}

// ConfigFromEnv enables delivery only when an operator chooses an HTTPS
// collector and has not set DO_NOT_TRACK.
func ConfigFromEnv(doNotTrack, endpoint string) Config {
	doNotTrack = strings.TrimSpace(doNotTrack)
	if doNotTrack == "1" || strings.EqualFold(doNotTrack, "true") {
		return Config{}
	}
	u, err := url.Parse(strings.TrimSpace(endpoint))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return Config{}
	}
	return Config{Enabled: true, Endpoint: u.String()}
}

// LogStartupStatus makes the telemetry state observable without logging
// the raw environment value or any telemetry data.
func LogStartupStatus(logger *slog.Logger, config Config) {
	if config.Enabled {
		logger.Info("self-host telemetry enabled")
		return
	}
	logger.Info("self-host telemetry disabled")
}
