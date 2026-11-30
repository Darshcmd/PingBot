#!/bin/zsh
# Started at login by launchd (com.aigateway.freellmapi). Local only: 127.0.0.1.
set -a; source "$HOME/ai-gateway/secrets.env"; set +a
export NODE_ENV=production PORT=3001 HOST=127.0.0.1
export FREEAPI_DB_PATH="$HOME/ai-gateway/data/freeapi.db"
export FREEAPI_CONFIG_PATH="$HOME/ai-gateway/freellmapi-config.json"
cd "$HOME/ai-gateway/src/freellmapi"
exec /opt/homebrew/opt/node@22/bin/node server/dist/index.js
