#!/bin/bash
DEPLOY_PATH="/opt/digifun-pim"
LOG_DIR="${DEPLOY_PATH}/logs"
DATE=$(date +%Y%m%d_%H%M%S)

echo "[${DATE}] Starting import..." >> ${LOG_DIR}/import.log

# Run import via Docker
docker exec pim-app npm run import:all >> ${LOG_DIR}/import.log 2>&1

if [ $? -eq 0 ]; then
    echo "[${DATE}] Import completed successfully" >> ${LOG_DIR}/import.log
else
    echo "[${DATE}] Import failed" >> ${LOG_DIR}/import.log
fi

# Keep only last 100 lines of log
tail -n 100 ${LOG_DIR}/import.log > ${LOG_DIR}/import.log.tmp
mv ${LOG_DIR}/import.log.tmp ${LOG_DIR}/import.log
