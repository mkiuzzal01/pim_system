#!/bin/bash
# AboutYou Auto-Export Script

LOG_FILE="/opt/digifun-pim/logs/aboutyou-export.log"
API_KEY="${ABOUTYOU_API_KEY:-your_aboutyou_api_key}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@digifun.store}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-change_this_password}"

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] $1" >> $LOG_FILE
}

log "Starting AboutYou export..."

# Check if API is accessible
TEST=$(curl -s --max-time 10 "https://partner.aboutyou.com/api/v1/brands/" -H "X-API-Key: ${API_KEY}" | grep -c '"id"')
if [ "$TEST" -eq 0 ]; then
    log "API not accessible (Cloudflare block?), skipping"
    exit 0
fi

# Get auth token
TOKEN=$(curl -s -X POST "http://localhost:3000/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${ADMIN_EMAIL}\",\"password\":\"${ADMIN_PASSWORD}\"}" | jq -r ".access_token")

if [ "$TOKEN" == "null" ] || [ -z "$TOKEN" ]; then
    log "ERROR: Failed to get auth token"
    exit 1
fi

# Export 25 products (small batches for stability)
RESULT=$(curl -s --max-time 180 -X POST "http://localhost:3000/api/exports/aboutyou/export?limit=25" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN")

CREATED=$(echo $RESULT | jq -r '.stats.created // 0')
FAILED=$(echo $RESULT | jq -r '.stats.failed // 0')
log "Export: created=$CREATED, failed=$FAILED"

# Publish new products
if [ "$CREATED" -gt 0 ]; then
    sleep 5
    STYLE_KEYS=$(curl -sL "https://partner.aboutyou.com/api/v1/products/?status=draft&per_page=100" \
      -H "X-API-Key: ${API_KEY}" | jq -r '[.items[].style_key] | unique | .[]' 2>/dev/null)

    if [ -n "$STYLE_KEYS" ]; then
        ITEMS=$(echo "$STYLE_KEYS" | jq -R -s -c 'split("\n") | map(select(length > 0)) | map({style_key: ., status: "published"})')
        curl -s -X PUT "https://partner.aboutyou.com/api/v1/products/status" \
          -H "X-API-Key: ${API_KEY}" \
          -H "Content-Type: application/json" \
          -d "{\"items\":${ITEMS}}" > /dev/null
        log "Published draft products"
    fi
fi

log "Done"
