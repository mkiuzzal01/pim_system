#!/bin/bash

# DigiFun PIM Deployment Script for Ubuntu 24
# This script sets up the PIM system on a fresh Ubuntu 24 server

set -e

echo "🚀 Starting DigiFun PIM deployment..."

# Update system
echo "📦 Updating system packages..."
sudo apt-get update && sudo apt-get upgrade -y

# Install required packages
echo "📦 Installing dependencies..."
sudo apt-get install -y \
    curl \
    git \
    build-essential \
    nginx \
    certbot \
    python3-certbot-nginx \
    ufw

# Install Docker
echo "🐳 Installing Docker..."
if ! command -v docker &> /dev/null; then
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    sudo usermod -aG docker $USER
    rm get-docker.sh
fi

# Install Docker Compose
echo "🐳 Installing Docker Compose..."
if ! command -v docker-compose &> /dev/null; then
    sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
    sudo chmod +x /usr/local/bin/docker-compose
fi

# Install Node.js 20
echo "📦 Installing Node.js..."
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Setup firewall
echo "🔒 Configuring firewall..."
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 3000/tcp
sudo ufw --force enable

# Create application directory
echo "📁 Creating application directory..."
sudo mkdir -p /opt/digifun-pim
sudo chown -R $USER:$USER /opt/digifun-pim

# Clone or copy the application
echo "📥 Deploying application..."
cd /opt/digifun-pim

# Copy your application files here or clone from git
# git clone https://github.com/your-repo/digifun-pim.git .

# Create environment file
echo "🔧 Creating environment configuration..."
cat > .env.production << EOF
NODE_ENV=production
PORT=3000
JWT_SECRET=$(openssl rand -base64 32)

# Database
DB_HOST=postgres
DB_PORT=5432
DB_USERNAME=pim_user
DB_PASSWORD=$(openssl rand -base64 32)
DB_DATABASE=digifun_pim

# Redis
REDIS_HOST=redis
REDIS_PORT=6379

# Suppliers
DREAMLOVE_FEED_URL=https://store.dreamlove.es/dyndata/exportaciones/csvzip/catalog_1_53_125_2_ee457f06864bdce94e116a76f7be041b_csv_plain.csv
MATTERHORN_FEED_URL=https://matterhorn-moda.de/xmldata/products_full_dev.php?type=products_xml_ver2
PASSION_FEED_URL=https://www.passion-deutschland.de/export/produkt_import_g.csv

# Galaxus Export
GALAXUS_SFTP_HOST=ftp.digitecgalaxus.ch
GALAXUS_SFTP_PORT=22
GALAXUS_SFTP_USERNAME=digifun
GALAXUS_SFTP_PASSWORD=DjBDJUddajkG2P2O0Tt8
GALAXUS_SFTP_DIRECTORY=ProductData

# TEMU API (add your credentials)
TEMU_APP_KEY=your_app_key_here
TEMU_APP_SECRET=your_app_secret_here
TEMU_ACCESS_TOKEN=your_access_token_here
TEMU_API_URL=https://openapi.temumx.com

# Admin User
ADMIN_EMAIL=admin@digifun.store
ADMIN_PASSWORD=$(openssl rand -base64 16)
EOF

echo "⚠️  Please update the TEMU credentials in .env.production"
echo "📝 Admin password: $(grep ADMIN_PASSWORD .env.production | cut -d'=' -f2)"

# Create required directories
echo "📁 Creating required directories..."
mkdir -p exports uploads

# Build and start with Docker Compose
echo "🐳 Building and starting containers..."
docker-compose -f docker-compose.prod.yml --env-file .env.production up -d --build

# Create systemd service for auto-start
echo "🔧 Creating systemd service..."
sudo cat > /etc/systemd/system/digifun-pim.service << EOF
[Unit]
Description=DigiFun PIM System
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=/opt/digifun-pim
ExecStart=/usr/local/bin/docker-compose -f docker-compose.prod.yml --env-file .env.production up -d
ExecStop=/usr/local/bin/docker-compose -f docker-compose.prod.yml down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable digifun-pim

# Setup backup script
echo "💾 Creating backup script..."
cat > backup.sh << 'EOF'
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
EOF

chmod +x backup.sh

# Add backup to crontab (daily at 3 AM)
(crontab -l 2>/dev/null; echo "0 3 * * * /opt/digifun-pim/backup.sh") | crontab -

# Setup log rotation
echo "📝 Setting up log rotation..."
sudo cat > /etc/logrotate.d/digifun-pim << EOF
/opt/digifun-pim/logs/*.log {
    daily
    rotate 30
    compress
    delaycompress
    notifempty
    create 0640 $USER $USER
    sharedscripts
    postrotate
        docker restart pim-app >/dev/null 2>&1 || true
    endscript
}
EOF

echo "✅ Deployment completed successfully!"
echo ""
echo "📌 Important information:"
echo "   - Application URL: http://$(hostname -I | awk '{print $1}'):3000"
echo "   - Admin Email: admin@digifun.store"
echo "   - Admin Password: Check .env.production file"
echo "   - Database Password: Check .env.production file"
echo ""
echo "📝 Next steps:"
echo "   1. Update TEMU API credentials in .env.production"
echo "   2. Configure SSL certificate with: sudo certbot --nginx"
echo "   3. Update nginx configuration if needed"
echo "   4. Restart services: docker-compose -f docker-compose.prod.yml restart"
echo ""
echo "🎉 Your PIM system is ready!"