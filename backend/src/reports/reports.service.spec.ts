import { BadRequestException } from '@nestjs/common';
import { ReportsService } from './reports.service.js';
import { ReportStatus } from './schemas/report.schema.js';

describe('ReportsService review workflow', () => {
  const reportId = '507f1f77bcf86cd799439011';
  const reviewerId = '507f1f77bcf86cd799439012';
  const reporterId = '507f1f77bcf86cd799439013';
  const targetId = '507f1f77bcf86cd799439014';
  const authorId = '507f1f77bcf86cd799439015';

  let service: ReportsService;
  let reportModel: {
    findById: ReturnType<typeof vi.fn>;
    findByIdAndUpdate: ReturnType<typeof vi.fn>;
  };
  let auditLogs: { log: ReturnType<typeof vi.fn> };
  let notifications: { notify: ReturnType<typeof vi.fn> };
  let posts: { moderateContent: ReturnType<typeof vi.fn> };
  let report: Record<string, unknown>;

  beforeEach(() => {
    report = {
      _id: { toString: () => reportId },
      reporterId: { toString: () => reporterId },
      targetType: 'post',
      targetId: { toString: () => targetId },
    };
    reportModel = {
      findById: vi
        .fn()
        .mockReturnValue({ exec: vi.fn().mockResolvedValue(report) }),
      findByIdAndUpdate: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue(report),
      }),
    };
    auditLogs = { log: vi.fn().mockResolvedValue(undefined) };
    notifications = { notify: vi.fn().mockResolvedValue(undefined) };
    posts = { moderateContent: vi.fn().mockResolvedValue({ authorId }) };

    service = new ReportsService(
      reportModel as never,
      auditLogs as never,
      notifications as never,
      posts as never,
    );
  });

  it('hides reported content, resolves the report, records an audit log, and notifies both parties', async () => {
    const result = await service.review(
      reportId,
      reviewerId,
      undefined,
      '  reviewed  ',
      'hide',
    );

    expect(posts.moderateContent).toHaveBeenCalledWith(
      'post',
      targetId,
      'hide',
    );
    expect(reportModel.findByIdAndUpdate).toHaveBeenCalledWith(
      reportId,
      {
        $set: expect.objectContaining({
          status: ReportStatus.RESOLVED,
          moderatorNote: 'reviewed',
        }),
      },
      { returnDocument: 'after', runValidators: true },
    );
    expect(auditLogs.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: reviewerId,
        action: 'REPORT_REVIEWED',
        targetId: reportId,
        details: expect.objectContaining({
          status: ReportStatus.RESOLVED,
          action: 'hide',
          reporterId,
          contentId: targetId,
        }),
      }),
    );
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenNthCalledWith(
      1,
      reporterId,
      expect.any(String),
      expect.stringContaining(ReportStatus.RESOLVED),
      expect.objectContaining({ reportId, action: 'hide' }),
    );
    expect(notifications.notify).toHaveBeenNthCalledWith(
      2,
      authorId,
      expect.any(String),
      expect.stringContaining('hidden'),
      expect.objectContaining({ contentId: targetId, action: 'hide' }),
    );
    expect(result).toBe(report);
  });

  it('rejects unsupported review actions before looking up a report', async () => {
    await expect(
      service.review(reportId, reviewerId, 'pending' as ReportStatus),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(reportModel.findById).not.toHaveBeenCalled();
    expect(reportModel.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(posts.moderateContent).not.toHaveBeenCalled();
  });
});
