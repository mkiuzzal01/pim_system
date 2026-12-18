#!/bin/bash
DEPLOY_PATH="/opt/digifun-pim"
LOG_DIR="${DEPLOY_PATH}/logs"
DATE=$(date +%Y%m%d_%H%M%S)

echo "[${DATE}] Starting TEMU export..." >> ${LOG_DIR}/temu-export.log

# Run TEMU export via Docker
docker exec pim-app npm run export:temu >> ${LOG_DIR}/temu-export.log 2>&1

if [ $? -eq 0 ]; then
    echo "[${DATE}] TEMU export completed successfully" >> ${LOG_DIR}/temu-export.log
else
    echo "[${DATE}] TEMU export failed" >> ${LOG_DIR}/temu-export.log
fi

# Keep only last 100 lines of log
tail -n 100 ${LOG_DIR}/temu-export.log > ${LOG_DIR}/temu-export.log.tmp
mv ${LOG_DIR}/temu-export.log.tmp ${LOG_DIR}/temu-export.log
