#!/bin/bash
BACKUP_DIR="/opt/backups/digifun-pim"
DATE=$(date +%Y%m%d_%H%M%S)

mkdir -p $BACKUP_DIR

# Backup database
docker exec pim-postgres pg_dump -U pim_user digifun_pim | gzip > $BACKUP_DIR/db_$DATE.sql.gz

# Backup uploads and exports
tar -czf $BACKUP_DIR/files_$DATE.tar.gz /opt/digifun-pim/exports /opt/digifun-pim/uploads

# Keep only last 30 days of backups
find $BACKUP_DIR -type f -mtime +30 -delete

echo "Backup completed: $DATE"
