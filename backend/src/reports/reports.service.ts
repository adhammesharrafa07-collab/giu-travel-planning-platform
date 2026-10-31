
import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import {
  Report,
  ReportReason,
  ReportStatus,
} from './schemas/report.schema.js';
import { CreateReportDto } from './dto/create-report.dto.js';

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Report.name)
    private readonly reportModel: Model<Report>,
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

    const report = new this.reportModel({
      reporterId: new Types.ObjectId(reporterId),
      reason: dto.reason as ReportReason,
      description: dto.description.trim(),
      targetType: dto.targetType.trim().toLowerCase(),
      targetId: new Types.ObjectId(dto.targetId),
      status: ReportStatus.PENDING,
    });

    return report.save();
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
      ![ReportStatus.UNDER_REVIEW, ReportStatus.RESOLVED, ReportStatus.DISMISSED]
        .includes(status)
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

    return report;
  }
}
