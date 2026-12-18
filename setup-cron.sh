#!/bin/bash

# Setup cron jobs for DigiFun PIM
# This script should be run on the server after deployment

DEPLOY_PATH="/opt/digifun-pim"
LOG_DIR="${DEPLOY_PATH}/logs"

# Create log directory
mkdir -p ${LOG_DIR}

echo "⏰ Setting up cron jobs for PIM..."

# Create import script
cat > ${DEPLOY_PATH}/run-import.sh << 'EOF'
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
EOF

chmod +x ${DEPLOY_PATH}/run-import.sh

# Create export script for TEMU
cat > ${DEPLOY_PATH}/run-temu-export.sh << 'EOF'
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
EOF

chmod +x ${DEPLOY_PATH}/run-temu-export.sh

# Add cron jobs
echo "📝 Adding cron jobs..."

# Remove existing PIM cron jobs if any
crontab -l 2>/dev/null | grep -v "digifun-pim" | crontab -

# Add new cron jobs
(crontab -l 2>/dev/null; cat << CRON

# DigiFun PIM - Hourly import at minute 5
5 * * * * ${DEPLOY_PATH}/run-import.sh

# DigiFun PIM - Daily TEMU export at 6:30 AM
30 6 * * * ${DEPLOY_PATH}/run-temu-export.sh

# DigiFun PIM - Daily backup at 3:00 AM
0 3 * * * ${DEPLOY_PATH}/backup.sh

CRON
) | crontab -

echo "✅ Cron jobs configured:"
crontab -l | grep digifun-pim

echo ""
echo "📌 Scheduled tasks:"
echo "   - Hourly import: Every hour at minute 5"
echo "   - Daily TEMU export: Every day at 6:30 AM"
echo "   - Daily backup: Every day at 3:00 AM"
echo ""
echo "📝 Logs location:"
echo "   - Import: ${LOG_DIR}/import.log"
echo "   - TEMU export: ${LOG_DIR}/temu-export.log"
echo "   - Backups: /opt/backups/digifun-pim/"
echo ""
echo "🎉 Cron setup completed!"
