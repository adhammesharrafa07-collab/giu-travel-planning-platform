
import {
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  AuditLog,
  AuditLogDocument,
} from './schemas/audit-log.schema.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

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

  async findAll(pagination: PaginationDto = new PaginationDto()) {
    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const [items, total] = await Promise.all([
      this.auditLogModel.find().sort({ createdAt: -1 })
        .skip((page - 1) * limit).limit(limit).exec(),
      this.auditLogModel.countDocuments().exec(),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }
}
