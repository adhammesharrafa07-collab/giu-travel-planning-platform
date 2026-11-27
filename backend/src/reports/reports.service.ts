import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Report, ReportReason, ReportStatus } from './schemas/report.schema.js';
import { CreateReportDto } from './dto/create-report.dto.js';

import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationType } from '../notifications/schemas/notification.schema.js';
import { PostsService } from '../posts/posts.service.js';
import { PaginationDto } from '../common/dto/pagination.dto.js';

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Report.name)
    private readonly reportModel: Model<Report>,
    private readonly auditLogsService: AuditLogsService,
    private readonly notificationsService: NotificationsService,
    private readonly postsService: PostsService,
  ) {}

  async create(reporterId: string, dto: CreateReportDto): Promise<Report> {
    if (!Types.ObjectId.isValid(reporterId)) {
      throw new BadRequestException('Invalid reporter ID');
    }

    if (!Types.ObjectId.isValid(dto.targetId)) {
      throw new BadRequestException('Invalid target ID');
    }

    const targetType = dto.targetType.trim().toLowerCase();
    const targetId = new Types.ObjectId(dto.targetId);

    const existingReport = await this.reportModel
      .findOne({
        reporterId: new Types.ObjectId(reporterId),
        targetType,
        targetId,
      })
      .exec();

    if (existingReport) {
      throw new ConflictException('You have already reported this content.');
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
        throw new ConflictException('You have already reported this content.');
      }

      throw error;
    }
  }

  async findAll(status?: ReportStatus, pagination: PaginationDto = new PaginationDto()) {
    if (status && !Object.values(ReportStatus).includes(status)) {
      throw new BadRequestException('Invalid report status');
    }

    const filter = status ? { status } : {};

    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 10));
    const [items, total] = await Promise.all([
      this.reportModel.find(filter).sort({ createdAt: -1 })
        .skip((page - 1) * limit).limit(limit).exec(),
      this.reportModel.countDocuments(filter).exec(),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  async findAdminPage(status: ReportStatus | undefined, pagination: PaginationDto) {
    if (status && !Object.values(ReportStatus).includes(status)) {
      throw new BadRequestException('Invalid report status');
    }
    const page = Math.max(1, pagination.page ?? 1);
    const limit = Math.min(100, Math.max(1, pagination.limit ?? 10));
    const filter = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.reportModel.find(filter).populate('reporterId', 'name email')
        .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(),
      this.reportModel.countDocuments(filter).exec(),
    ]);
    return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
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
    status?: ReportStatus,
    moderatorNote?: string,
    action?: 'dismiss' | 'hide' | 'delete',
  ): Promise<Report> {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid report ID');
    }

    if (!Types.ObjectId.isValid(reviewerId)) {
      throw new BadRequestException('Invalid reviewer ID');
    }

    const resolvedStatus = action
      ? action === 'dismiss'
        ? ReportStatus.DISMISSED
        : ReportStatus.RESOLVED
      : status;

    if (
      !resolvedStatus ||
      ![
        ReportStatus.UNDER_REVIEW,
        ReportStatus.RESOLVED,
        ReportStatus.DISMISSED,
      ].includes(resolvedStatus)
    ) {
      throw new BadRequestException('Invalid review status');
    }

    let moderatedAuthorId: string | undefined;
    if (action === 'hide' || action === 'delete') {
      const existingReport = await this.findOne(id);
      const moderation = await this.postsService.moderateContent(
        existingReport.targetType,
        existingReport.targetId.toString(),
        action,
      );
      moderatedAuthorId = moderation.authorId;
    }

    const report = await this.reportModel
      .findByIdAndUpdate(
        id,
        {
          $set: {
            status: resolvedStatus,
            reviewedBy: new Types.ObjectId(reviewerId),
            moderatorNote: moderatorNote?.trim() || null,
            reviewedAt: new Date(),
          },
        },
        { returnDocument: 'after', runValidators: true },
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
        status: resolvedStatus,
        action: action ?? null,
        reporterId: report.reporterId.toString(),
        contentType: report.targetType,
        contentId: report.targetId.toString(),
      },
    });

    await this.notificationsService.notify(
      report.reporterId.toString(),
      NotificationType.MODERATION_RESULT,
      `Your report has been reviewed. Status: ${resolvedStatus}.`,
      {
        reportId: report._id.toString(),
        status: resolvedStatus,
        action: action ?? null,
      },
    );

    if (moderatedAuthorId) {
      await this.notificationsService.notify(
        moderatedAuthorId,
        NotificationType.MODERATION_RESULT,
        action === 'hide'
          ? 'Your reported content was hidden by a moderator.'
          : 'Your reported content was removed by a moderator.',
        {
          reportId: report._id.toString(),
          contentType: report.targetType,
          contentId: report.targetId.toString(),
          action,
        },
      );
    }

    return report;
  }
}
