import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ImportProgress {
  importId: string;
  supplierId: string;
  status: 'downloading' | 'parsing' | 'importing' | 'completed' | 'failed';
  message: string;
  current?: number;
  total?: number;
  percentage?: number;
  details?: {
    imported?: number;
    updated?: number;
    errors?: number;
    deactivated?: number;
  };
}

@WebSocketGateway({
  cors: {
    origin: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:5173'],
    credentials: true,
  },
  namespace: 'imports',
})
export class ImportsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(ImportsGateway.name);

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
      // this.logger.log(`Client connected: ${client.id}`);
      client.emit('connected', { message: 'Connected to import updates' });
    } catch {
      this.logger.warn(`Client ${client.id} rejected: invalid token`);
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket) {
    // this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('subscribe-import')
  handleSubscribeImport(client: Socket, importId: string) {
    client.join(`import-${importId}`);
    // this.logger.log(`Client ${client.id} subscribed to import ${importId}`);
    return { event: 'subscribed', data: { importId } };
  }

  @SubscribeMessage('unsubscribe-import')
  handleUnsubscribeImport(client: Socket, importId: string) {
    client.leave(`import-${importId}`);
    // this.logger.log(`Client ${client.id} unsubscribed from import ${importId}`);
    return { event: 'unsubscribed', data: { importId } };
  }

  // Emit progress to all clients watching this import
  emitImportProgress(progress: ImportProgress) {
    this.server
      .to(`import-${progress.importId}`)
      .emit('import-progress', progress);

    // Also emit to general channel for dashboard updates
    this.server.emit('import-update', {
      importId: progress.importId,
      supplierId: progress.supplierId,
      status: progress.status,
    });
  }

  // Emit download progress
  emitDownloadProgress(
    importId: string,
    supplierId: string,
    percentage: number,
  ) {
    this.emitImportProgress({
      importId,
      supplierId,
      status: 'downloading',
      message: `Downloading ${supplierId} feed...`,
      percentage,
    });
  }

  // Emit parsing progress
  emitParsingProgress(
    importId: string,
    supplierId: string,
    current: number,
    total: number,
  ) {
    this.emitImportProgress({
      importId,
      supplierId,
      status: 'parsing',
      message: `Parsing products from ${supplierId}...`,
      current,
      total,
      percentage: Math.round((current / total) * 100),
    });
  }

  // Emit import progress
  emitImportingProgress(
    importId: string,
    supplierId: string,
    current: number,
    total: number,
    details: ImportProgress['details'],
  ) {
    this.emitImportProgress({
      importId,
      supplierId,
      status: 'importing',
      message: `Importing products to database...`,
      current,
      total,
      percentage: Math.round((current / total) * 100),
      details,
    });
  }

  // Emit completion
  emitImportComplete(
    importId: string,
    supplierId: string,
    details: ImportProgress['details'],
  ) {
    this.emitImportProgress({
      importId,
      supplierId,
      status: 'completed',
      message: `Import completed successfully!`,
      percentage: 100,
      details,
    });
  }

  // Emit failure
  emitImportFailed(importId: string, supplierId: string, error: string) {
    this.emitImportProgress({
      importId,
      supplierId,
      status: 'failed',
      message: `Import failed: ${error}`,
      percentage: 0,
    });
  }
}
