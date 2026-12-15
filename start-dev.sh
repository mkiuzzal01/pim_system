#!/bin/bash

echo "🚀 Starting DigiFun PIM Development Environment..."

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo "❌ Docker is not running. Please start Docker first."
    exit 1
fi

# Start Docker containers
echo "🐳 Starting Docker containers..."
docker-compose up -d

# Wait for PostgreSQL to be ready
echo "⏳ Waiting for PostgreSQL to be ready..."
until docker-compose exec -T postgres pg_isready -U pim_user -d digifun_pim > /dev/null 2>&1; do
    sleep 1
done
echo "✅ PostgreSQL is ready!"

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
    echo "📦 Installing backend dependencies..."
    npm install
fi

if [ ! -d "client/node_modules" ]; then
    echo "📦 Installing frontend dependencies..."
    cd client && npm install && cd ..
fi

# Copy environment file if it doesn't exist
if [ ! -f ".env" ]; then
    echo "📋 Creating .env file..."
    cp .env.example .env
    echo "⚠️  Please update the .env file with your credentials!"
fi

# Start backend in background
echo "🚀 Starting backend server..."
npm run start:dev &
BACKEND_PID=$!

# Wait for backend to be ready
echo "⏳ Waiting for backend to be ready..."
until curl -s http://localhost:3000/api > /dev/null 2>&1; do
    sleep 1
done
echo "✅ Backend is ready!"

# Start frontend
echo "🚀 Starting frontend development server..."
cd client && npm run dev &
FRONTEND_PID=$!

# Function to cleanup on exit
cleanup() {
    echo ""
    echo "🛑 Stopping services..."
    kill $BACKEND_PID 2>/dev/null
    kill $FRONTEND_PID 2>/dev/null
    docker-compose down
    echo "✅ All services stopped"
}

trap cleanup EXIT

echo ""
echo "✅ Development environment is ready!"
echo ""
echo "📌 Access points:"
echo "   Frontend:    http://localhost:5173"
echo "   Backend API: http://localhost:3000"
echo "   Swagger:     http://localhost:3000/api"
echo "   Adminer:     http://localhost:8080"
echo ""
echo "📋 Default credentials:"
echo "   Email:    admin@digifun.store"
echo "   Password: admin123"
echo ""
echo "Press Ctrl+C to stop all services..."

# Keep script running
wait