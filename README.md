# DigiFun PIM System

Ein schlankes Product Information Management System für die Verwaltung von Produktdaten aus mehreren Lieferanten mit automatischen Exporten zu verschiedenen Marktplätzen.

## 🚀 Features

### Import
- **Automatischer Import** von 3 Lieferanten:
  - Dreamlove (Spanien) - CSV
  - Matterhorn Moda (Polen) - XML
  - MW Grosshandel (Polen) - CSV
- **Deaktivierung** von Produkten, die nicht mehr im Feed sind
- **Audit-Log** für alle Änderungen
- **Scheduled Imports** (täglich um 2:00 Uhr)

### Export
- **Galaxus** - CSV mit SFTP Upload
- **TEMU** - API Integration (nur Polen-Produkte)
- **Trendyol** - Excel Export
- **Scheduled Exports** (täglich 6:00-8:00 Uhr)

### Verwaltung
- **Product CRUD** mit Filter und Suche
- **Bulk-Operationen** (Aktivieren/Deaktivieren)
- **Kategorien-Management**
- **Import/Export Historie**
- **Statistiken Dashboard**

## 🛠 Tech Stack

- **Backend:** NestJS (TypeScript)
- **Frontend:** React + Vite + Tailwind CSS
- **Datenbank:** PostgreSQL
- **Cache/Queue:** Redis + Bull
- **Container:** Docker

## 📋 Voraussetzungen

- Node.js 20+
- Docker & Docker Compose
- PostgreSQL 16
- Redis 7

## 🚀 Quick Start

### 1. Repository klonen
```bash
git clone <repository-url>
cd digifun-pim
```

### 2. Environment einrichten
```bash
cp .env.example .env
# .env Datei mit deinen Credentials bearbeiten
```

### 3. Docker Container starten
```bash
docker-compose up -d
```

### 4. Dependencies installieren
```bash
# Backend
npm install

# Frontend
cd client
npm install
```

### 5. Anwendung starten
```bash
# Backend (Port 3000)
npm run start:dev

# Frontend (Port 5173) - in neuem Terminal
cd client
npm run dev
```

### 6. Login
- URL: http://localhost:5173
- Email: admin@digifun.store
- Password: admin123

## 🔧 Development

### Backend Commands
```bash
npm run start:dev     # Development mit Hot-Reload
npm run build        # Production Build
npm run test         # Tests ausführen
npm run lint         # Code Linting
```

### Frontend Commands
```bash
cd client
npm run dev          # Development Server
npm run build        # Production Build
npm run preview      # Production Preview
```

### Datenbank-Migrationen
```bash
npm run migration:generate --name=MigrationName
npm run migration:run
npm run migration:revert
```

## 🐳 Docker

**Full guide:** see [DOCKER.md](./DOCKER.md)

### Quick start (all services in Docker)
```bash
cp .env.docker.example .env
# Edit .env with strong secrets
docker compose up -d --build
docker compose logs -f app
```

- API: http://localhost:3000/api  
- Swagger: http://localhost:3000/api/docs  
- Health: http://localhost:3000/api/health  
- Test script: `.\scripts\test-api.ps1`

### Development (DB + Redis only in Docker)
```bash
docker compose up -d postgres redis
npm run start:dev
```

## 📦 Deployment (Hetzner Ubuntu 24)

### Automatisches Deployment
```bash
chmod +x deploy.sh
sudo ./deploy.sh
```

### Manuelles Deployment

1. **Server vorbereiten:**
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install docker docker-compose nginx certbot
```

2. **Anwendung kopieren:**
```bash
scp -r . user@server:/opt/digifun-pim
```

3. **Environment konfigurieren:**
```bash
cp .env.example .env.production
# Credentials eintragen
```

4. **Container starten:**
```bash
docker-compose -f docker-compose.prod.yml up -d
```

5. **SSL einrichten:**
```bash
sudo certbot --nginx -d your-domain.com
```

## 📊 API Dokumentation

Swagger UI verfügbar unter: http://localhost:3000/api

### Hauptendpunkte

#### Authentication
- `POST /auth/login` - Anmelden
- `GET /auth/profile` - Profil abrufen

#### Products
- `GET /products` - Alle Produkte (mit Filtern)
- `GET /products/:id` - Einzelnes Produkt
- `PUT /products/:id` - Produkt aktualisieren
- `POST /products/:id/toggle-active` - Aktivierung umschalten
- `POST /products/bulk/toggle-active` - Bulk-Aktivierung

#### Imports
- `POST /imports/trigger/:supplierId` - Import starten
- `GET /imports/history` - Import-Historie
- `GET /imports/audit/product/:id` - Produkt-Audit

#### Exports
- `POST /exports/trigger/:type` - Export starten
- `GET /exports/history` - Export-Historie
- `GET /exports/statistics` - Export-Statistiken

## 🔒 Sicherheit

- JWT-basierte Authentifizierung (+ optional `X-API-Key` für Cron/Imports/Exports)
- Rate limiting (100 req/min; Login 10/min)
- Helmet HTTP security headers
- Passwort-Hashing mit bcrypt
- TypeORM `synchronize` disabled in production (migrations only)
- Environment-basierte Secrets — never commit `.env`

## 📝 Wartung

### Backups
```bash
# Datenbank-Backup
docker exec pim-postgres pg_dump -U pim_user digifun_pim > backup.sql

# Dateien-Backup
tar -czf backup.tar.gz exports/ uploads/
```

### Logs
```bash
# Container Logs
docker-compose logs -f app

# Nginx Logs
tail -f /var/log/nginx/access.log
```

### Monitoring
- Health-Check: http://localhost:3000/api/health
- Redis Monitor: `docker exec -it pim-redis redis-cli monitor`
- PostgreSQL: Adminer unter http://localhost:8080

## 🤝 Support

Bei Fragen oder Problemen:
- GitHub Issues erstellen
- Logs überprüfen
- Environment-Variablen validieren

## 📄 Lizenz

Proprietary - DigiFun GmbH