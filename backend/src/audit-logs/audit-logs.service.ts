
import {
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  AuditLog,
  AuditLogDocument,
} from './schemas/audit-log.schema.js';

@Injectable()
export class AuditLogsService {
  constructor(
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLogDocument>,
  ) {}

  async log(data: {
    actorId: string;
    action: string;
    targetType: string;
    targetId: string;
    details?: Record<string, unknown>;
  }): Promise<AuditLogDocument> {
    const auditLog = new this.auditLogModel({
      actorId: new Types.ObjectId(data.actorId),
      action: data.action,
      targetType: data.targetType,
      targetId: new Types.ObjectId(data.targetId),
      details: data.details ?? {},
    });

    return auditLog.save();
  }

  async findAll(): Promise<AuditLogDocument[]> {
    return this.auditLogModel
      .find()
      .sort({ createdAt: -1 })
      .exec();
  }
}
