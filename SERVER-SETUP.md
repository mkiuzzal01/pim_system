# DigiFun PIM - Server Setup Guide

## Deployment auf pim.digifun.store

### Voraussetzungen auf dem Server

```bash
# Docker & Docker Compose installieren
curl -fsSL https://get.docker.com | sh
sudo apt-get install docker-compose-plugin

# Caddy installieren (oder nginx)
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install caddy
```

### 1. Deployment durchführen

**Auf deinem lokalen Rechner:**

```bash
# 1. Server-IP im Script anpassen
nano deploy-to-server.sh
# Ändere: SERVER_HOST="your-server-ip" zu deiner Server-IP

# 2. Deployment starten
./deploy-to-server.sh
```

### 2. Server-Konfiguration

**Auf dem Server (SSH):**

```bash
# 1. Environment-Variablen anpassen
cd /opt/digifun-pim
nano .env

# Wichtig: Aktualisiere diese Werte:
# - JWT_SECRET
# - DB_PASSWORD
# - TEMU_APP_KEY
# - TEMU_APP_SECRET
# - TEMU_ACCESS_TOKEN
# - GALAXUS_SFTP_PASSWORD
# - ADMIN_PASSWORD
# - AMORUBI_WOO_CONSUMER_KEY
# - AMORUBI_WOO_CONSUMER_SECRET

# 2. Container neu starten
docker-compose -f docker-compose.prod.yml restart
```

### 3. Reverse Proxy konfigurieren

#### Option A: Caddy (empfohlen)

```bash
# Caddyfile kopieren
sudo cp /opt/digifun-pim/Caddyfile /etc/caddy/Caddyfile

# Caddy neu laden
sudo systemctl reload caddy
```

#### Option B: nginx

```bash
# nginx Config kopieren
sudo cp /opt/digifun-pim/nginx-pim.conf /etc/nginx/sites-available/pim.digifun.store
sudo ln -s /etc/nginx/sites-available/pim.digifun.store /etc/nginx/sites-enabled/

# SSL Zertifikat mit Let's Encrypt
sudo certbot --nginx -d pim.digifun.store

# nginx neu laden
sudo systemctl reload nginx
```

### 4. Cron Jobs einrichten

```bash
cd /opt/digifun-pim
./setup-cron.sh
```

Das richtet folgende Jobs ein:
- **Stündlicher Import** (Minute 5 jeder Stunde)
- **Täglicher TEMU Export** (6:30 Uhr morgens)
- **Tägliches Backup** (3:00 Uhr nachts)

### 5. Überprüfung

```bash
# Container Status
docker ps | grep pim

# Logs anschauen
docker logs pim-app -f

# PIM aufrufen
curl https://pim.digifun.store/api/health

# Cron Jobs prüfen
crontab -l | grep digifun
```

## Wichtige Pfade

- **Application**: `/opt/digifun-pim`
- **Logs**: `/opt/digifun-pim/logs/`
- **Exports**: `/opt/digifun-pim/exports/`
- **Uploads**: `/opt/digifun-pim/uploads/`
- **Backups**: `/opt/backups/digifun-pim/`

## Nützliche Befehle

```bash
# Container neu starten
cd /opt/digifun-pim
docker-compose -f docker-compose.prod.yml restart

# Logs anschauen
docker logs pim-app -f
docker logs pim-postgres
docker logs pim-redis

# Import manuell ausführen
./run-import.sh

# TEMU Export manuell ausführen
./run-temu-export.sh

# Backup manuell ausführen
./backup.sh

# Container komplett neu bauen
docker-compose -f docker-compose.prod.yml down
docker-compose -f docker-compose.prod.yml up -d --build
```

## TEMU IP Whitelist

Stelle sicher, dass die Server-IP bei TEMU in der Whitelist ist:

1. Gehe zum TEMU Developer Portal
2. Navigiere zu API Settings
3. Füge die Server-IP zur Whitelist hinzu

Server-IP abrufen:
```bash
curl ifconfig.me
```

## Troubleshooting

### Container starten nicht

```bash
# Logs prüfen
docker-compose -f docker-compose.prod.yml logs

# Ports prüfen
sudo netstat -tulpn | grep -E '3000|5432|6379'
```

### TEMU Export schlägt fehl

```bash
# Log anschauen
tail -f logs/temu-export.log

# Manuell testen
docker exec -it pim-app npm run export:temu
```

### Import funktioniert nicht

```bash
# Log anschauen
tail -f logs/import.log

# Manuell testen
docker exec -it pim-app npm run import:all
```

## Support

Bei Problemen:
1. Logs prüfen: `docker logs pim-app -f`
2. Container Status: `docker ps -a`
3. Disk Space: `df -h`
4. Memory: `free -h`
