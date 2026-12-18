import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';

@WebSocketGateway({
  namespace: 'exports',
  cors: {
    origin: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:5173'],
    credentials: true,
  },
})
export class ExportsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ExportsGateway.name);

  constructor(private configService: ConfigService) {}

  handleConnection(client: Socket) {
    const token =
      client.handshake.auth?.token ||
      client.handshake.headers?.authorization?.replace('Bearer ', '');
    if (!token) {
      this.logger.warn(`Client ${client.id} rejected: no auth token`);
      client.disconnect();
      return;
    }
    try {
      const jwt = require('jsonwebtoken');
      const secret = this.configService.get('jwt.secret');
      jwt.verify(token, secret);
      // this.logger.log(`Client connected to exports: ${client.id}`);
    } catch {
      this.logger.warn(`Client ${client.id} rejected: invalid token`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    // this.logger.log(`Client disconnected from exports: ${client.id}`);
  }

  emitExportProgress(
    exportType: string,
    current: number,
    total: number,
    message?: string,
    details?: any,
  ) {
    this.server.emit('export:progress', {
      exportType,
      current,
      total,
      message,
      details,
      timestamp: new Date(),
    });
  }

  emitExportComplete(exportType: string, stats: any) {
    this.server.emit('export:complete', {
      exportType,
      stats,
      timestamp: new Date(),
    });
  }

  emitExportFailed(exportType: string, error: string) {
    this.server.emit('export:failed', {
      exportType,
      error,
      timestamp: new Date(),
    });
  }
}
