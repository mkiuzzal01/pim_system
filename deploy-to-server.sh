#!/bin/bash

# DigiFun PIM - Server Deployment Script
# Deploy to pim.digifun.store

set -e

SERVER_USER="root"
SERVER_HOST="your-server-ip"  # CHANGE THIS
DEPLOY_PATH="/opt/digifun-pim"
DOMAIN="pim.digifun.store"

echo "🚀 Starting deployment to ${DOMAIN}..."

# Build locally first
echo "🏗️  Building application locally..."
npm run build

# Create deployment package
echo "📦 Creating deployment package..."
tar -czf pim-deploy.tar.gz \
    --exclude='node_modules' \
    --exclude='.git' \
    --exclude='*.log' \
    --exclude='dist' \
    --exclude='client/node_modules' \
    --exclude='client/dist' \
    .

# Copy to server
echo "📤 Uploading to server..."
scp pim-deploy.tar.gz ${SERVER_USER}@${SERVER_HOST}:/tmp/

# Execute deployment on server
echo "🔧 Executing deployment on server..."
ssh ${SERVER_USER}@${SERVER_HOST} << 'ENDSSH'
set -e

DEPLOY_PATH="/opt/digifun-pim"
DOMAIN="pim.digifun.store"

# Create directories
echo "📁 Creating directories..."
mkdir -p ${DEPLOY_PATH}
cd ${DEPLOY_PATH}

# Extract files
echo "📦 Extracting files..."
tar -xzf /tmp/pim-deploy.tar.gz
rm /tmp/pim-deploy.tar.gz

# Create required directories
mkdir -p exports uploads logs

# Copy .env.production if it doesn't exist
if [ ! -f .env ]; then
    echo "⚠️  Creating .env from .env.production template..."
    cp .env.production .env
    echo "📝 Please edit /opt/digifun-pim/.env with your production credentials!"
fi

# Build and start containers
echo "🐳 Starting Docker containers..."
docker-compose -f docker-compose.prod.yml up -d --build

# Wait for services to be ready
echo "⏳ Waiting for services to start..."
sleep 10

# Check if containers are running
docker ps | grep pim-

echo "✅ Deployment completed!"

ENDSSH

# Clean up local tar
rm pim-deploy.tar.gz

echo ""
echo "🎉 Deployment to ${DOMAIN} completed successfully!"
echo ""
echo "📝 Next steps on server:"
echo "   1. Edit /opt/digifun-pim/.env with production credentials"
echo "   2. Configure Caddy/nginx for ${DOMAIN}"
echo "   3. Set up cron job for hourly imports"
echo "   4. Restart: docker-compose -f docker-compose.prod.yml restart"
