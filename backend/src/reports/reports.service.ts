
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  Report,
  ReportReason,
  ReportStatus,
} from './schemas/report.schema.js';
import { CreateReportDto } from './dto/create-report.dto.js';

import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Report.name)
    private readonly reportModel: Model<Report>,
    private readonly auditLogsService: AuditLogsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async create(
    reporterId: string,
    dto: CreateReportDto,
  ): Promise<Report> {
    if (!Types.ObjectId.isValid(reporterId)) {
      throw new BadRequestException('Invalid reporter ID');
    }

    if (!Types.ObjectId.isValid(dto.targetId)) {
      throw new BadRequestException('Invalid target ID');
    }

    const targetType = dto.targetType.trim().toLowerCase();
    const targetId = new Types.ObjectId(dto.targetId);

    const existingReport = await this.reportModel.findOne({
      reporterId: new Types.ObjectId(reporterId),
      targetType,
      targetId,
    }).exec();

    if (existingReport) {
      throw new ConflictException(
        'You have already reported this content.',
      );
    }

    try {
      const report = new this.reportModel({
        reporterId: new Types.ObjectId(reporterId),
        reason: dto.reason as ReportReason,
        description: dto.description.trim(),
        targetType,
        targetId,
        status: ReportStatus.PENDING,
      });

      return await report.save();
    } catch (error: unknown) {
      // The unique database index also protects against simultaneous requests.
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      ) {
        throw new ConflictException(
          'You have already reported this content.',
        );
      }

      throw error;
    }
  }

  async findAll(status?: ReportStatus): Promise<Report[]> {
    if (status && !Object.values(ReportStatus).includes(status)) {
      throw new BadRequestException('Invalid report status');
    }

    const filter = status ? { status } : {};

    return this.reportModel
      .find(filter)
      .sort({ createdAt: -1 })
      .exec();
  }

  async findOne(id: string): Promise<Report> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid report ID');
    }

    const report = await this.reportModel.findById(id).exec();

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    return report;
  }

  async review(
    id: string,
    reviewerId: string,
    status: ReportStatus,
    moderatorNote?: string,
  ): Promise<Report> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid report ID');
    }

    if (!Types.ObjectId.isValid(reviewerId)) {
      throw new BadRequestException('Invalid reviewer ID');
    }

    if (
      ![
        ReportStatus.UNDER_REVIEW,
        ReportStatus.RESOLVED,
        ReportStatus.DISMISSED,
      ].includes(status)
    ) {
      throw new BadRequestException('Invalid review status');
    }

    const report = await this.reportModel
      .findByIdAndUpdate(
        id,
        {
          $set: {
            status,
            reviewedBy: new Types.ObjectId(reviewerId),
            moderatorNote: moderatorNote?.trim() || null,
            reviewedAt: new Date(),
          },
        },
        { new: true, runValidators: true },
      )
      .exec();

    if (!report) {
      throw new NotFoundException('Report not found');
    }

    await this.auditLogsService.log({
      actorId: reviewerId,
      action: 'REPORT_REVIEWED',
      targetType: 'report',
      targetId: report._id.toString(),
      details: {
        status,
        reporterId: report.reporterId.toString(),
        contentType: report.targetType,
        contentId: report.targetId.toString(),
      },
    });

    await this.notificationsService.notify(
      report.reporterId.toString(),
      NotificationType.MODERATION_RESULT,
      `Your report has been reviewed. Status: ${status}.`,
      {
        reportId: report._id.toString(),
        status,
      },
    );

    return report;
  }
}
