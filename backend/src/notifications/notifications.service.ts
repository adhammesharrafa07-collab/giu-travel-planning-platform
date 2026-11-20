
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from './schemas/notification.schema.js';

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
  ) {}

  async notify(
    userId: string,
    type: NotificationType,
    message: string,
    meta: Record<string, unknown> = {},
  ) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }

    return this.notificationModel.create({
      userId: new Types.ObjectId(userId),
      type,
      message,
      meta,
    });
  }

  async findForUser(
    userId: string,
    options: { page?: number; limit?: number; unreadOnly?: boolean } = {},
  ) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }

    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(options.limit ?? 10)),
    );

    const filter: { userId: Types.ObjectId; isRead?: boolean } = {
      userId: new Types.ObjectId(userId),
    };

    if (options.unreadOnly) {
      filter.isRead = false;
    }

    const unread = { userId: filter.userId, isRead: false };
    const [notifications, total, unreadCount] = await Promise.all([
      this.notificationModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.notificationModel.countDocuments(filter).exec(),
      this.notificationModel.countDocuments(unread).exec(),
    ]);

    return {
      notifications,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    if (
      !Types.ObjectId.isValid(userId) ||
      !Types.ObjectId.isValid(notificationId)
    ) {
      throw new BadRequestException('Invalid user or notification ID');
    }

    const notification = await this.notificationModel.findById(notificationId);

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    if (notification.userId.toString() !== userId) {
      throw new ForbiddenException(
        'You cannot modify another user’s notification',
      );
    }

    notification.isRead = true;
    await notification.save();

    return {
      message: 'Notification marked as read',
      notification,
    };
  }

  async markAllAsRead(userId: string) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid user ID');
    }

    const result = await this.notificationModel.updateMany(
      {
        userId: new Types.ObjectId(userId),
        isRead: false,
      },
      { $set: { isRead: true } },
    );

    return {
      message: 'All notifications marked as read',
      modifiedCount: result.modifiedCount,
    };
  }
}
